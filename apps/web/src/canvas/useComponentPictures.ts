import * as React from "react";
import { effectiveArtworkTheme, type Component, type Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { pngBytesToDataUrl } from "../projects/useProjectThumbnails.ts";
import { componentPictureKeys } from "./componentPictureKey.ts";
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

/** How many pictures are kept. The one not asked for the longest goes first. */
const KEPT = 1_000;
/** Pictures by their key, for each engine; null: the component cannot be drawn. */
const kept = new WeakMap<MatrixRenderLoader, Map<string, ComponentPicture | null>>();

function keptBy(loader: MatrixRenderLoader): Map<string, ComponentPicture | null> {
  let cache = kept.get(loader);
  if (!cache) kept.set(loader, (cache = new Map()));
  return cache;
}

export function keep(cache: Map<string, ComponentPicture | null>, key: string, picture: ComponentPicture | null): void {
  // Asking for a picture again puts it at the end: the one not asked for the longest goes first.
  cache.delete(key);
  cache.set(key, picture);
  if (cache.size > KEPT) cache.delete(cache.keys().next().value!);
}

/**
 * A picture of each component as a new instance of it looks, drawn by the engine in the theme of the artwork. A component
 * that cannot be drawn has no picture. A picture is kept until what it shows changes, so only the changed ones are drawn
 * again, and with `wanted` only those a person can see. Until then the old picture stays. Work is sequential, gives the
 * page a turn after each one and waits for typing.
 */
export function useComponentPictures(input: {
  document: Document;
  loadRenderer?: MatrixRenderLoader | undefined;
  assetUrls?: Readonly<Record<string, string>> | undefined;
  /** The components to draw, by id; without it all of the document. */
  wanted?: ReadonlySet<string> | undefined;
}): Readonly<Record<string, ComponentPicture>> {
  const { document, loadRenderer = loadCanvasRenderer, assetUrls, wanted } = input;
  const theme = effectiveArtworkTheme(document);
  const density = window.devicePixelRatio;
  const [, setDrawn] = React.useState(0);
  const last = React.useRef(new Map<string, ComponentPicture>());
  const latest = React.useRef(document);
  latest.current = document;

  const { components, tokens, component_sets: sets, fonts, styles, token_collections: collections } = document;
  const { breakpoints } = document.manifest;
  const keyOf = React.useMemo(
    () => componentPictureKeys(latest.current, { theme, density, assetUrls }),
    // The key holds stored token forms, their collections' modes and saved styles, not only resolved values.
    [components, tokens, collections, sets, fonts, styles, breakpoints, theme, density, assetUrls],
  );
  const asked = React.useMemo(
    () => components.filter((component) => !wanted || wanted.has(component.id.value)).map((component) => ({ component, key: keyOf(component) })),
    [components, keyOf, wanted],
  );

  const cache = keptBy(loadRenderer);
  const pictures: Record<string, ComponentPicture> = {};
  for (const { component, key } of asked) {
    const id = component.id.value;
    const picture = cache.get(key);
    if (picture === null) last.current.delete(id);
    else if (picture) {
      // A picture that is asked for stays: move it to the end of the kept ones.
      cache.delete(key);
      cache.set(key, picture);
      last.current.set(id, picture);
    }
    const shown = last.current.get(id);
    if (shown) pictures[id] = shown;
  }

  // Not by what is still missing: a picture that is done must not start the work over.
  const signature = asked.map(({ key }) => key).join();
  React.useEffect(() => {
    const missing = asked.filter(({ key }) => !cache.has(key));
    if (missing.length === 0) return;
    let cancelled = false;
    const controller = new AbortController();
    const run = async () => {
      let renderer: RustRenderer;
      try {
        renderer = await loadRenderer(controller.signal);
      } catch {
        return;
      }
      try {
        const now = latest.current;
        if (!cancelled) await syncDocumentAssets(renderer, { ...now, manifest: { ...now.manifest, pages: [] } }, assetUrls ?? {}).settled;
        const variant = MATRIX_RENDER_VARIANTS.find((item) => item.id === theme)!;
        for (const { component, key } of missing) {
          if (cancelled) break;
          const result = renderMatrixPlan(renderer, planMatrixRender(now, component, startingVariant(component), variant), density);
          keep(cache, key, result.status === "ready" ? { src: pngBytesToDataUrl(result.png), width: result.width, height: result.height, ...(result.leftOut ? { leftOut: result.leftOut } : {}) } : null);
          setDrawn((count) => count + 1);
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      } finally {
        renderer.dispose();
      }
    };
    // A picture that is there may wait for the typing to end; an empty place may not.
    const timer = setTimeout(() => void run(), missing.some(({ component }) => !last.current.has(component.id.value)) ? 0 : 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
    // `asked` is what `signature` names.
  }, [signature, loadRenderer]);

  return pictures;
}
