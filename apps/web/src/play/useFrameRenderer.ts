import * as React from "react";
import { documentInUse, snapshotView, type Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import type { LocalProject } from "../components/LocalProjectContext";
import { loadCanvasRenderer } from "../canvas/wasmArtifact.ts";
import type { ExportAssetInput } from "../export/exportAreas.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { drawFrameAtWidth, rasterizeFrame, type FrameRasterResult } from "./framePreview.ts";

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
  // Everything on the page shares the renderer, so frames are drawn one at a time.
  const queueRef = React.useRef<Promise<unknown>>(Promise.resolve());
  const exact = React.useCallback(
    async (frameId: string, width: number, change?: (document: Document) => Document): Promise<ExactPicture> => {
      const pending = rendererRef.current;
      if (!project || !pending) return null;
      const renderer = await pending;
      const result = queueRef.current.then(() => {
        if (rendererRef.current !== pending) return null;
        const document = documentInUse(snapshotView(project.commands.getSnapshot()));
        return drawFrameAtWidth({ document: change ? change(document) : document, frameId, renderer, width });
      });
      queueRef.current = result.catch(() => undefined);
      return result;
    },
    [project],
  );
  const draw = React.useCallback(
    async (frameId: string, options: { change?: (document: Document) => Document; maxScale?: 1 } = {}): Promise<FrameRasterResult> => {
      if (!project) return { ok: false, error: "FRAME_NOT_FOUND" };
      rendererRef.current ??= loadCanvasRenderer();
      assetsRef.current ??= (async () => {
        if (typeof project.session.listAssets !== "function") return [];
        const listed = await project.session.listAssets();
        if (!listed.ok) throw new Error(storageErrorMessage(listed.error));
        return listed.value.assets.map((asset) => ({ sha256: asset.sha256, mimeType: asset.mimeType, bytes: asset.bytes }));
      })();
      const [renderer, assets] = await Promise.all([rendererRef.current, assetsRef.current]);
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
  return { draw, exact };
}
