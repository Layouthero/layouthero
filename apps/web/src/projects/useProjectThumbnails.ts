import * as React from "react";
import type { Document, Node, Page } from "@layouthero/core";
import { layersLeftOut, type RustRenderer } from "@layouthero/renderer";
import { pageFrom, pictureOrigin, surfaceForPage, type SurfaceSize } from "../canvas/surface.ts";
import { widthViewDocument } from "../canvas/widthViews.ts";
import { assetDataUrl, documentImageLayerAssets } from "../canvas/assetLayers.ts";
import { loadCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { documentImageFillAssets } from "../canvas/imageFills.ts";
import { syncDocumentAssets } from "../canvas/rendererAssets.ts";
import type {
  IndexedDbCheckpointRepository,
  LoadedProject,
  ProjectSummary,
  StorageResult,
} from "../storage/index.ts";
import { translateNow } from "../i18n/index.ts";

export const MAX_THUMBNAIL_SURFACE_DIMENSION = 2048;
export const MAX_THUMBNAIL_PIXELS = 2_500_000;
export const MAX_THUMBNAIL_PNG_BYTES = 4 * 1024 * 1024;

export type ProjectThumbnailUnavailableReason =
  | "empty"
  | "too-large"
  | "too-heavy"
  | "renderer-unavailable"
  | "render-failed"
  | "read-failed"
  | "stale";

export type ProjectThumbnailState =
  | { status: "loading" }
  | {
      status: "ready";
      src: string;
      width: number;
      height: number;
      /** Names of the layers that could not be drawn. */
      leftOut?: string[];
    }
  | {
      status: "unavailable";
      reason: ProjectThumbnailUnavailableReason;
      message: string;
    };

export type ProjectThumbnailSummary = Pick<
  ProjectSummary,
  "projectId" | "documentId" | "title" | "revision" | "documentRevision"
>;

export type ThumbnailRendererLoader = (signal?: AbortSignal) => Promise<RustRenderer>;
/** Where a picture is drawn from: the projects, or the bin. */
export type ThumbnailRepository = {
  open(projectId: string): Promise<StorageResult<Pick<LoadedProject, "projectId" | "documentId" | "revision" | "documentRevision" | "document">>>;
} & Partial<Pick<IndexedDbCheckpointRepository, "listProjectAssets">>;

/**
 * Stable cache/preview identity for a durable project record.
 * A rename or edit increments the stored revisions, so the old preview key no
 * longer matches any displayed card and can never be reused as the new preview.
 */
export function projectThumbnailKey(
  summary: Pick<ProjectThumbnailSummary, "projectId" | "documentId" | "revision" | "documentRevision">,
): string {
  return `${summary.projectId}:${summary.documentId}:${summary.revision}:${summary.documentRevision}`;
}

export function matchesDurableSummary(
  summary: ProjectThumbnailSummary,
  opened: Pick<LoadedProject, "projectId" | "documentId" | "revision" | "documentRevision" | "document">,
): boolean {
  const manifest = opened.document.manifest;
  return (
    opened.projectId === summary.projectId &&
    opened.documentId === summary.documentId &&
    opened.revision === summary.revision &&
    opened.documentRevision === summary.documentRevision &&
    manifest.project_id.value === summary.projectId &&
    manifest.document_id.value === summary.documentId &&
    manifest.revision === summary.documentRevision
  );
}

export function pngBytesToDataUrl(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return `data:image/png;base64,${btoa(binary)}`;
}

function unavailable(
  reason: ProjectThumbnailUnavailableReason,
  message: string,
): ProjectThumbnailState {
  return { status: "unavailable", reason, message };
}

/** The frame a person sees first: of the frames in the top row, the one farthest to the left. */
export function firstFrame(page: Page): Node | null {
  const roots = new Set(page.ordered_root_ids.map((id) => id.value));
  const frames = page.nodes.filter((node) => roots.has(node.id.value) && node.kind === "frame" && node.visible);
  const top = frames.reduce<Node | null>((best, node) => (!best || node.geometry.y < best.geometry.y ? node : best), null);
  if (!top) return null;
  const row = top.geometry.y + top.geometry.height / 2;
  return frames.filter((node) => node.geometry.y < row).reduce((best, node) => (node.geometry.x < best.geometry.x ? node : best), top);
}

/** The surface of one frame. Of a very long page the beginning is drawn, as much as the limits allow. */
function surfaceForFrame(width: number, height: number): SurfaceSize {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  return { ok: true, width: w, height: Math.max(1, Math.min(h, MAX_THUMBNAIL_SURFACE_DIMENSION, Math.floor(MAX_THUMBNAIL_PIXELS / w))), warnings: [] };
}

function firstPageDocument(document: Document, page: Page): Document {
  if (document.manifest.pages.length === 1 && document.manifest.pages[0] === page) return document;
  return {
    ...document,
    manifest: {
      ...document.manifest,
      pages: [page],
    },
  };
}

function surfaceLimitError(width: number, height: number): string | null {
  if (width > MAX_THUMBNAIL_SURFACE_DIMENSION || height > MAX_THUMBNAIL_SURFACE_DIMENSION) {
    return translateNow("thumb.err.pierwszaStronaPrzekraczaLimitPx", { width, height, maxThumbnailSurfaceDimension: MAX_THUMBNAIL_SURFACE_DIMENSION });
  }
  if (width * height > MAX_THUMBNAIL_PIXELS) {
    return translateNow("thumb.err.pierwszaStronaPrzekraczaLimitPikseli", { width, height, maxThumbnailPixels: MAX_THUMBNAIL_PIXELS });
  }
  return null;
}

export interface UseProjectThumbnailsOptions {
  repository: ThumbnailRepository;
  summaries: readonly ProjectThumbnailSummary[];
  loadRenderer?: ThumbnailRendererLoader;
  maxSurfaceDimension?: number;
  maxPixels?: number;
}

/**
 * Render previews of the first frame of the first page from durable IndexedDB documents with the real
 * browser WASM renderer. Work runs sequentially, stale async results are
 * dropped by key/generation, and the shared renderer is disposed on unmount.
 */
export function useProjectThumbnails({
  repository,
  summaries,
  loadRenderer = loadCanvasRenderer,
  maxSurfaceDimension = MAX_THUMBNAIL_SURFACE_DIMENSION,
  maxPixels = MAX_THUMBNAIL_PIXELS,
}: UseProjectThumbnailsOptions): Record<string, ProjectThumbnailState> {
  const [thumbnails, setThumbnails] = React.useState<Record<string, ProjectThumbnailState>>({});
  const cacheRef = React.useRef(new Map<string, ProjectThumbnailState>());
  const generationRef = React.useRef(0);
  const mountedRef = React.useRef(false);
  const rendererEpochRef = React.useRef(0);
  const abortRef = React.useRef<AbortController | null>(null);
  const rendererRef = React.useRef<RustRenderer | null>(null);
  const rendererPromiseRef = React.useRef<Promise<RustRenderer> | null>(null);

  const ensureRenderer = React.useCallback((): Promise<RustRenderer> => {
    if (rendererRef.current) return Promise.resolve(rendererRef.current);
    if (rendererPromiseRef.current) return rendererPromiseRef.current;

    const epoch = rendererEpochRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    const promise = loadRenderer(controller.signal).then((renderer) => {
      if (!mountedRef.current || rendererEpochRef.current !== epoch) {
        renderer.dispose();
        throw new Error("Renderer thumbnail load was cancelled.");
      }
      rendererRef.current = renderer;
      return renderer;
    });
    rendererPromiseRef.current = promise;
    void promise.catch(() => {
      if (rendererPromiseRef.current === promise) rendererPromiseRef.current = null;
    });
    return promise;
  }, [loadRenderer]);

  React.useEffect(() => {
    mountedRef.current = true;
    rendererEpochRef.current += 1;
    return () => {
      mountedRef.current = false;
      rendererEpochRef.current += 1;
      generationRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      rendererRef.current?.dispose();
      rendererRef.current = null;
      rendererPromiseRef.current = null;
    };
  }, [loadRenderer]);

  const summarySignature = summaries.map(projectThumbnailKey).join("|");

  React.useEffect(() => {
    const generation = ++generationRef.current;
    let cancelled = false;
    const currentKeys = new Set(summaries.map(projectThumbnailKey));

    for (const key of [...cacheRef.current.keys()]) {
      if (!currentKeys.has(key)) cacheRef.current.delete(key);
    }

    const nextState: Record<string, ProjectThumbnailState> = {};
    const pending: ProjectThumbnailSummary[] = [];
    for (const summary of summaries) {
      const key = projectThumbnailKey(summary);
      const cached = cacheRef.current.get(key);
      if (cached) {
        nextState[key] = cached;
      } else {
        nextState[key] = { status: "loading" };
        pending.push(summary);
      }
    }
    setThumbnails(nextState);

    if (pending.length === 0) {
      return () => {
        cancelled = true;
        if (generationRef.current === generation) generationRef.current += 1;
      };
    }

    const isCurrent = () => !cancelled && generationRef.current === generation;

    const commit = (summary: ProjectThumbnailSummary, state: ProjectThumbnailState) => {
      const key = projectThumbnailKey(summary);
      if (!isCurrent() || !currentKeys.has(key)) return;
      cacheRef.current.set(key, state);
      setThumbnails((previous) => ({ ...previous, [key]: state }));
    };

    void (async () => {
      for (let index = 0; index < pending.length; index += 1) {
        if (!isCurrent()) return;
        const summary = pending[index]!;
        let openedResult;
        try {
          openedResult = await repository.open(summary.projectId);
        } catch {
          if (!isCurrent()) return;
          commit(summary, unavailable("read-failed", translateNow("thumb.err.nieUdaloSieOdczytacZapisanego")));
          continue;
        }
        if (!isCurrent()) return;
        if (!openedResult.ok) {
          commit(
            summary,
            unavailable(
              "read-failed",
              openedResult.error.code === "NOT_FOUND"
                ? translateNow("thumb.err.projektNieJestJuzDostepny")
                : translateNow("thumb.err.nieUdaloSieOdczytacZapisanego"),
            ),
          );
          continue;
        }
        const opened = openedResult.value;
        if (!matchesDurableSummary(summary, opened)) {
          commit(
            summary,
            unavailable("stale", translateNow("thumb.err.projektZmienilSieOdWczytania")),
          );
          continue;
        }

        const page = opened.document.manifest.pages[0];
        if (!page) {
          commit(summary, unavailable("empty", translateNow("thumb.err.projektNieMaPierwszejStrony")));
          continue;
        }
        if (page.ordered_root_ids.length === 0) {
          commit(summary, unavailable("empty", translateNow("thumb.err.pierwszaStronaProjektuJestPusta")));
          continue;
        }

        const frame = firstFrame(page);
        const loose = pageFrom(page, pictureOrigin([page]));
        let surface = frame ? surfaceForFrame(frame.geometry.width, frame.geometry.height) : surfaceForPage(loose);
        if (!surface.ok) {
          commit(summary, unavailable("too-large", translateNow("thumb.err.obrazPodgladuPrzekraczaLimitRozmiaru")));
          continue;
        }
        const limitError = surfaceLimitError(surface.width, surface.height);
        if (limitError) {
          commit(summary, unavailable("too-large", translateNow("thumb.err.obrazPodgladuPrzekraczaLimitRozmiaru")));
          continue;
        }
        if (
          surface.width > maxSurfaceDimension ||
          surface.height > maxSurfaceDimension ||
          surface.width * surface.height > maxPixels
        ) {
          commit(
            summary,
            unavailable(
              "too-large",
              translateNow("thumb.err.pierwszaStronaPrzekraczaSkonfigurowanyLimit", { width: surface.width, height: surface.height }),
            ),
          );
          continue;
        }

        let renderer: RustRenderer;
        try {
          renderer = await ensureRenderer();
        } catch {
          if (!isCurrent()) return;
          for (let rest = index; rest < pending.length; rest += 1) {
            if (!isCurrent()) return;
            commit(
              pending[rest]!,
              unavailable(
                "renderer-unavailable",
                translateNow("thumb.err.rendererWasmJestNiedostepnyMiniatura"),
              ),
            );
          }
          return;
        }
        if (!isCurrent()) return;

        // One whole frame without its neighbours; loose layers with no frame are shown as the page has them.
        const pageDocument =
          (frame && widthViewDocument(opened.document, page.id.value, frame.id.value, frame.geometry.width)) || firstPageDocument(opened.document, loose);
        // The renderer draws image fills and image layers, so it needs the project's pixels first.
        const usesAssets = documentImageFillAssets(pageDocument).size > 0 || documentImageLayerAssets(pageDocument).size > 0;
        const assetUrls: Record<string, string> = {};
        if (usesAssets && repository.listProjectAssets) {
          const listed = await repository.listProjectAssets(summary.projectId);
          if (!isCurrent()) return;
          if (listed.ok) {
            for (const asset of listed.value.assets) {
              assetUrls[asset.sha256] = assetDataUrl(asset.mimeType, asset.bytes);
            }
          }
        }
        const synced = syncDocumentAssets(renderer, pageDocument, assetUrls);
        if (synced.settled) await synced.settled;
        if (!isCurrent()) return;

        let scene;
        try {
          scene = renderer.projectShapes(
            pageDocument,
            surface.width,
            surface.height,
          );
          // A frame that hugs its content is not always as high as its stored size says.
          const drawn = frame ? scene.nodes.find((node) => node.id === frame.id.value) : undefined;
          const fitted = drawn ? surfaceForFrame(surface.width, drawn.height) : surface;
          if (fitted.ok && fitted.height !== surface.height && fitted.width * fitted.height <= maxPixels && fitted.height <= maxSurfaceDimension) {
            surface = fitted;
            scene = renderer.projectShapes(pageDocument, surface.width, surface.height);
          }
        } catch {
          if (!isCurrent()) return;
          commit(summary, unavailable("render-failed", translateNow("thumb.err.nieUdaloSieWyrenderowacPierwszej")));
          continue;
        }
        if (!isCurrent()) return;
        if (
          scene.width !== surface.width ||
          scene.height !== surface.height ||
          scene.png.byteLength === 0
        ) {
          commit(summary, unavailable("render-failed", translateNow("thumb.err.rendererZwrocilNiepelnyObrazPodgladu")));
          continue;
        }
        if (scene.png.byteLength > MAX_THUMBNAIL_PNG_BYTES) {
          commit(summary, unavailable("too-heavy", translateNow("thumb.err.obrazPodgladuPrzekraczaLimitRozmiaru")));
          continue;
        }
        const leftOut = layersLeftOut(pageDocument, scene).map((layer) => layer.name);
        commit(summary, {
          status: "ready",
          src: pngBytesToDataUrl(scene.png),
          width: scene.width,
          height: scene.height,
          ...(leftOut.length > 0 ? { leftOut } : {}),
        });
      }
    })();

    return () => {
      cancelled = true;
      if (generationRef.current === generation) generationRef.current += 1;
    };
    // The signature keeps inline summary arrays stable when only card titles or
    // parent render state change; a new identity/revision always creates a new key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ensureRenderer, loadRenderer, maxPixels, maxSurfaceDimension, repository, summarySignature]);

  return thumbnails;
}
