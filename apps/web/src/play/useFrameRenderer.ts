import * as React from "react";
import { documentInUse, snapshotView, type Document } from "@layouthero/core";
import { onFontKept, type RustRenderer } from "@layouthero/renderer";
import type { LocalProject } from "../components/LocalProjectContext";
import { loadCanvasRenderer } from "../canvas/wasmArtifact.ts";
import type { ExportAssetInput } from "../export/exportAreas.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { drawFrameAtWidth, drawLookRegion, lookMemory, rasterizeFrame, type FrameRasterResult, type LookPicture } from "./framePreview.ts";
import type { PlayVariants } from "./playNavigation.ts";

export type ExactPicture = Awaited<ReturnType<typeof drawFrameAtWidth>>;

/**
 * Draws frames of the open project. One renderer for as long as the view is shown, disposed on leave; it only reads.
 * `exact` draws a frame that `draw` has shown once more, for the given number of device pixels across.
 */
export function useFrameRenderer(project: LocalProject | null) {
  const rendererRef = React.useRef<Promise<RustRenderer> | null>(null);
  const assetsRef = React.useRef<Promise<ExportAssetInput[]> | null>(null);
  React.useEffect(
    () => () => {
      const pending = rendererRef.current;
      rendererRef.current = null;
      void pending?.then((renderer) => renderer.dispose(), () => undefined);
    },
    [],
  );
  // What was drawn for looks before; of this project only.
  const memoryRef = React.useRef(lookMemory());
  React.useEffect(() => {
    memoryRef.current = lookMemory();
  }, [project]);
  // A font of the build that arrives late changes what the letters look like, so nothing kept holds.
  React.useEffect(() => onFontKept(() => void (memoryRef.current = lookMemory())), []);
  // Everything on the page shares the renderer, so frames are drawn one at a time.
  const queueRef = React.useRef<Promise<unknown>>(Promise.resolve());
  const ensureAssets = React.useCallback(async () => {
    assetsRef.current ??= (async () => {
      if (!project || typeof project.session.listAssets !== "function") return [];
      const listed = await project.session.listAssets();
      if (!listed.ok) throw new Error(storageErrorMessage(listed.error));
      return listed.value.assets.map((asset) => ({ sha256: asset.sha256, mimeType: asset.mimeType, bytes: asset.bytes }));
    })();
    return assetsRef.current;
  }, [project]);
  const exact = React.useCallback(
    async (frameId: string, width: number, change?: (document: Document) => Document): Promise<ExactPicture> => {
      const pending = rendererRef.current;
      if (!project || !pending) return null;
      const [renderer, assets] = await Promise.all([pending, ensureAssets()]);
      const result = queueRef.current.then(() => {
        if (rendererRef.current !== pending) return null;
        const document = documentInUse(snapshotView(project.commands.getSnapshot()));
        return drawFrameAtWidth({ document: change ? change(document) : document, frameId, renderer, assets, width });
      });
      queueRef.current = result.catch(() => undefined);
      return result;
    },
    [project, ensureAssets],
  );
  const draw = React.useCallback(
    async (frameId: string, options: { change?: (document: Document) => Document; maxScale?: 1 } = {}): Promise<FrameRasterResult> => {
      if (!project) return { ok: false, error: "FRAME_NOT_FOUND" };
      rendererRef.current ??= loadCanvasRenderer();
      const [renderer, assets] = await Promise.all([rendererRef.current, ensureAssets()]);
      const result = queueRef.current.then(() => {
        const document = documentInUse(snapshotView(project.commands.getSnapshot()));
        return rasterizeFrame({
          document: options.change ? options.change(document) : document,
          frameId,
          renderer,
          assets,
          ...(options.maxScale ? { maxScale: options.maxScale } : {}),
        });
      });
      queueRef.current = result.catch(() => undefined);
      return result;
    },
    [project],
  );
  // The part of a frame a set of looks changes, drawn at the shown scale: laid over the picture of
  // the frame, which never carries looks.
  const region = React.useCallback(
    async (frameId: string, looks: Readonly<Record<string, string>>, variants: PlayVariants, shownWidth: number, stale: () => boolean): Promise<LookPicture | null> => {
      if (!project) return null;
      rendererRef.current ??= loadCanvasRenderer();
      const [renderer, assets] = await Promise.all([rendererRef.current, ensureAssets()]);
      const result = queueRef.current.then(() => {
        // A pointer swept over ten controls waits for the last one, not for all before it.
        if (stale()) return null;
        const document = documentInUse(snapshotView(project.commands.getSnapshot()));
        return drawLookRegion({ document, frameId, renderer, assets, looks, variants, shownWidth, pixelRatio: window.devicePixelRatio || 1, memory: memoryRef.current });
      });
      queueRef.current = result.catch(() => undefined);
      return result;
    },
    [project, ensureAssets],
  );
  return { draw, exact, region };
}
