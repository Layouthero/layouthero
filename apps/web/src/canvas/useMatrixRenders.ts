import * as React from "react";
import type { Component, Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { pngBytesToDataUrl } from "../projects/useProjectThumbnails.ts";
import { syncDocumentAssets } from "./rendererAssets.ts";
import { loadCanvasRenderer } from "./wasmArtifact.ts";
import {
  MATRIX_RENDER_VARIANTS,
  planMatrixRender,
  renderMatrixPlan,
  type MatrixRenderVariant,
} from "./matrixRender.ts";
import type { ComponentMatrixCell } from "./componentMatrix.ts";

export type MatrixRenderLoader = (signal?: AbortSignal) => Promise<RustRenderer>;

export type MatrixImageState =
  | { status: "loading" }
  | { status: "ready"; src: string; width: number; height: number; own: readonly [number, number]; leftOut?: string[] }
  | { status: "skipped"; reason: "no-long-label" | "too-large" | "no-root" }
  | { status: "error"; message: string };

export type MatrixRendersState =
  | { renderer: "loading" }
  | { renderer: "unavailable"; message: string }
  | { renderer: "ready"; images: Readonly<Record<string, MatrixImageState>> };

export const matrixImageKey = (cell: ComponentMatrixCell, variant: MatrixRenderVariant["id"]): string =>
  `${cell.label}|${variant}`;

const NO_ASSETS: Readonly<Record<string, string>> = {};

/**
 * DS14: real renders of every supported matrix cell (light, dark, long label, two widths) with the
 * WASM renderer. Work is sequential and yields between renders; stale runs are dropped when the
 * document, component or cell list changes. A renderer that cannot load is reported, never faked.
 */
export function useMatrixRenders(input: {
  document: Document;
  component: Component;
  cells: readonly ComponentMatrixCell[];
  loadRenderer?: MatrixRenderLoader;
  /** Images of the project by SHA-256, as the canvas gets them. */
  assetUrls?: Readonly<Record<string, string>>;
}): MatrixRendersState {
  const { document, component, cells, loadRenderer = loadCanvasRenderer, assetUrls = NO_ASSETS } = input;
  const [state, setState] = React.useState<MatrixRendersState>({ renderer: "loading" });
  const rendererRef = React.useRef<RustRenderer | null>(null);

  React.useEffect(
    () => () => {
      rendererRef.current?.dispose();
      rendererRef.current = null;
    },
    [],
  );

  React.useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const supported = cells.filter((cell) => cell.supported);
    const initial: Record<string, MatrixImageState> = {};
    for (const cell of supported) {
      for (const variant of MATRIX_RENDER_VARIANTS) initial[matrixImageKey(cell, variant.id)] = { status: "loading" };
    }
    setState((prev) => (prev.renderer === "ready" ? { renderer: "ready", images: { ...prev.images, ...initial } } : { renderer: "loading" }));

    const run = async () => {
      let renderer = rendererRef.current;
      if (!renderer) {
        try {
          renderer = await loadRenderer(controller.signal);
        } catch (error) {
          if (!cancelled) {
            setState({ renderer: "unavailable", message: error instanceof Error ? error.message : String(error) });
          }
          return;
        }
        if (cancelled) {
          renderer.dispose();
          return;
        }
        rendererRef.current = renderer;
      }
      await syncDocumentAssets(renderer, { ...document, manifest: { ...document.manifest, pages: [] } }, assetUrls).settled;
      if (cancelled) return;
      const images: Record<string, MatrixImageState> = { ...initial };
      if (!cancelled) setState({ renderer: "ready", images: { ...images } });
      for (const cell of supported) {
        for (const variant of MATRIX_RENDER_VARIANTS) {
          if (cancelled) return;
          const result = renderMatrixPlan(
            renderer,
            planMatrixRender(document, component, cell.combination, variant),
            window.devicePixelRatio,
          );
          images[matrixImageKey(cell, variant.id)] =
            result.status === "ready"
              ? { status: "ready", src: pngBytesToDataUrl(result.png), width: result.width, height: result.height, own: result.own, ...(result.leftOut ? { leftOut: result.leftOut } : {}) }
              : result;
        }
        // Publish per cell, then give the main thread a turn.
        if (!cancelled) setState({ renderer: "ready", images: { ...images } });
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    };
    // Debounce so typing in other panels does not re-render every cell on each revision.
    const timer = setTimeout(() => void run(), 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [document, component, cells, loadRenderer, assetUrls]);

  return state;
}
