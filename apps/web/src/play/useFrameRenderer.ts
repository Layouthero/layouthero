import * as React from "react";
import { documentInUse, gifPlayback, pictureRefs, snapshotView, type Document } from "@layouthero/core";
import { onFontKept, type RustRenderer } from "@layouthero/renderer";
import type { LocalProject } from "../components/LocalProjectContext";
import { loadCanvasRenderer } from "../canvas/wasmArtifact.ts";
import type { ExportAssetInput } from "../export/exportAreas.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { assetDataUrl } from "../canvas/assetLayers.ts";
import { syncDocumentAssets } from "../canvas/rendererAssets.ts";
import { collectDocumentFrames, projectMotionFrame, drawFrameAtWidth, drawLookRegion, lookMemory, rasterizeFrame, type FrameRasterResult, type LookPicture } from "./framePreview.ts";
import type { PlayVariants } from "./playNavigation.ts";

export type MotionTiming = NonNullable<ReturnType<typeof gifPlayback>>;
export type PrepareMotion = (
  frameId: string, variants: PlayVariants, looks: Readonly<Record<string, string>>, cancelled: () => boolean,
) => Promise<(NonNullable<ReturnType<typeof projectMotionFrame>> & { timing: ReadonlyMap<string, MotionTiming> }) | null>;

export type ExactPicture = Awaited<ReturnType<typeof drawFrameAtWidth>>;

/**
 * Draws frames of the open project. One renderer for as long as the view is shown, disposed on leave; it only reads.
 * `exact` draws a frame that `draw` has shown once more, for the given number of device pixels across.
 */
export function useFrameRenderer(project: LocalProject | null) {
  const rendererRef = React.useRef<Promise<RustRenderer> | null>(null);
  const motionRef = React.useRef<Promise<RustRenderer> | null>(null);
  const motionAssets = React.useRef(new Map<string, MotionTiming | null>());
  const assetsRef = React.useRef<Promise<ExportAssetInput[]> | null>(null);
  React.useEffect(
    () => () => {
      const pending = rendererRef.current;
      rendererRef.current = null;
      void pending?.then((renderer) => renderer.dispose(), () => undefined);
      const motion = motionRef.current;
      motionRef.current = null;
      motionAssets.current.clear();
      assetsRef.current = null;
      void motion?.then((renderer) => renderer.dispose(), () => undefined);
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
  const prepareMotion: PrepareMotion = React.useCallback(async (frameId, variants, looks, cancelled) => {
    if (!project) return null;
    const document = documentInUse(snapshotView(project.commands.getSnapshot()));
    const found = collectDocumentFrames(document).find((frame) => frame.id === frameId);
    const page = document.manifest.pages.find((entry) => entry.id.value === found?.pageId);
    if (!document.animated_pictures?.length || !page) return null;
    const refs = pictureRefs([page.nodes, document.components]);
    if (!document.animated_pictures.some((hash) => refs.has(hash))) return null;
    const assets = await ensureAssets();
    if (cancelled()) return null;
    const pending = motionRef.current ??= loadCanvasRenderer();
    const renderer = await pending;
    if (cancelled() || pending !== motionRef.current || !renderer.keepMotionProjection) return null;

    // All Play surfaces share this renderer. Retain all the still assets needed by any of them.
    const allRefs = pictureRefs([document.manifest.pages, document.components]);
    const used = new Set(document.animated_pictures.filter((id) => allRefs.has(id)));
    const urls = Object.fromEntries(assets.map((asset) => [asset.sha256, assetDataUrl(asset.mimeType, asset.bytes)]));
    await syncDocumentAssets(renderer, document, urls).settled;
    if (cancelled() || pending !== motionRef.current) return null;
    for (const asset of assets) {
      if (!used.has(asset.sha256) || motionAssets.current.has(asset.sha256)) continue;
      const timing = gifPlayback(asset.bytes);
      const ready = timing && renderer.registerAsset?.(`motion:${asset.sha256}`, asset.bytes).ok;
      motionAssets.current.set(asset.sha256, ready ? timing : null);
    }
    const projected = projectMotionFrame({ document, frameId, renderer, variants, looks });
    if (!projected) return null;
    const timing = new Map<string, MotionTiming>();
    for (const [hash, bounds] of Object.entries(projected.scene.bounds)) {
      const info = motionAssets.current.get(hash);
      if (info && bounds.some((box) => box.x < projected.width && box.y < projected.height && box.x + box.width > 0 && box.y + box.height > 0)) {
        timing.set(hash, info);
      }
    }
    if (timing.size > 0) return { ...projected, timing };
    projected.scene.dispose();
    return null;
  }, [project, ensureAssets]);

  return { draw, exact, region, prepareMotion };
}
