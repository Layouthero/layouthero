import * as React from "react";
import { effectiveArtworkTheme, type Component, type Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { pngBytesToDataUrl } from "../projects/useProjectThumbnails.ts";
import { MATRIX_RENDER_VARIANTS, planMatrixRender, renderMatrixPlan } from "./matrixRender.ts";
import { syncDocumentAssets } from "./rendererAssets.ts";
import type { MatrixRenderLoader } from "./useMatrixRenders.ts";
import { loadCanvasRenderer } from "./wasmArtifact.ts";

export interface ComponentPicture {
  src: string;
  width: number;
  height: number;
  /** Names of its layers that could not be drawn. */
  leftOut?: string[];
}

/** The values a new instance starts with. */
const startingVariant = (component: Component): Record<string, string> =>
  Object.fromEntries((component.variant_axes ?? []).map((axis) => [axis.name, axis.default_value ?? axis.values[0] ?? ""]));

/**
 * A picture of each component as a new instance of it looks, drawn by the engine in the theme of the artwork. A component
 * that cannot be drawn has no picture. Work is sequential, gives the page a turn after each one and waits for typing.
 */
export function useComponentPictures(input: {
  document: Document;
  loadRenderer?: MatrixRenderLoader | undefined;
  assetUrls?: Readonly<Record<string, string>> | undefined;
}): Readonly<Record<string, ComponentPicture>> {
  const { document, loadRenderer = loadCanvasRenderer, assetUrls } = input;
  const { components, tokens } = document;
  const [pictures, setPictures] = React.useState<Readonly<Record<string, ComponentPicture>>>({});
  const latest = React.useRef(document);
  latest.current = document;
  const theme = effectiveArtworkTheme(document);

  React.useEffect(() => {
    if (components.length === 0) return;
    let cancelled = false;
    let renderer: RustRenderer | null = null;
    const controller = new AbortController();
    const run = async () => {
      try {
        renderer = await loadRenderer(controller.signal);
      } catch {
        return;
      }
      const now = latest.current;
      if (!cancelled) await syncDocumentAssets(renderer, { ...now, manifest: { ...now.manifest, pages: [] } }, assetUrls ?? {}).settled;
      const variant = MATRIX_RENDER_VARIANTS.find((item) => item.id === theme)!;
      for (const component of components) {
        if (cancelled) break;
        const result = renderMatrixPlan(renderer, planMatrixRender(now, component, startingVariant(component), variant), window.devicePixelRatio);
        if (result.status === "ready") {
          const picture = { src: pngBytesToDataUrl(result.png), width: result.width, height: result.height, ...(result.leftOut ? { leftOut: result.leftOut } : {}) };
          setPictures((before) => ({ ...before, [component.id.value]: picture }));
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      renderer.dispose();
      renderer = null;
    };
    const timer = setTimeout(() => void run(), 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [components, tokens, theme, loadRenderer, assetUrls]);

  return pictures;
}
