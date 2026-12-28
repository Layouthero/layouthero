// The audit inputs Review and Deliver share, so both judge a document by the same geometry and assets.
import type { Document } from "@layouthero/core";
import {
  projectLayoutBoxesAsync,
  throwIfAborted,
  type AsyncAuditControls,
  type QualityOptions,
} from "@layouthero/quality";
import type { RustRenderer } from "@layouthero/renderer";
import { layoutOnlyEngine, projectLayoutBoxes } from "./layoutProjections.ts";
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
      return { assetHashes, layoutProjections: projectLayoutBoxes(layoutOnlyEngine(renderer), document) };
    } finally {
      renderer.dispose();
    }
  } catch {
    return { assetHashes, layoutProjections: undefined };
  }
}

/** Cooperative async {@link collectAuditOptions} that yields between projections and aborts on cancel. */
export async function collectAuditOptionsAsync(
  document: Document,
  assetHashes: string[] | undefined,
  loadRenderer: (signal?: AbortSignal) => Promise<RustRenderer>,
  controls?: AsyncAuditControls,
): Promise<QualityOptions> {
  throwIfAborted(controls?.signal);
  let renderer: RustRenderer;
  try {
    renderer = await loadRenderer(controls?.signal);
  } catch (error) {
    throwIfAborted(controls?.signal);
    void error;
    return { assetHashes, layoutProjections: undefined };
  }
  try {
    await readFetchedFonts(document);
    throwIfAborted(controls?.signal);
    const layoutProjections = await projectLayoutBoxesAsync(layoutOnlyEngine(renderer), document, undefined, controls);
    return { assetHashes, layoutProjections };
  } catch (error) {
    throwIfAborted(controls?.signal);
    void error;
    return { assetHashes, layoutProjections: undefined };
  } finally {
    renderer.dispose();
  }
}
