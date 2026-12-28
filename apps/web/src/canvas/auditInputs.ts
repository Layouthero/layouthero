// The audit inputs Review and Deliver share, so both judge a document by the same geometry and assets.
import type { Document } from "@layouthero/core";
import type { QualityOptions } from "@layouthero/quality";
import type { RustRenderer } from "@layouthero/renderer";
import { projectLayoutBoxes } from "./layoutProjections.ts";
import { readFetchedFonts } from "./rendererAssets.ts";

/**
 * Clip/overlap/overflow rules judge the engine's computed layout at each preview width.
 * Without a renderer (unsupported browser) they fall back to authored geometry.
 */
export async function collectAuditOptions(
  document: Document,
  assetHashes: string[] | undefined,
  loadRenderer: () => Promise<RustRenderer>,
): Promise<QualityOptions> {
  try {
    const renderer = await loadRenderer();
    try {
      // Letters are measured with the files they are drawn with.
      await readFetchedFonts(document);
      return { assetHashes, layoutProjections: projectLayoutBoxes(renderer, document) };
    } finally {
      renderer.dispose();
    }
  } catch {
    return { assetHashes, layoutProjections: undefined };
  }
}
