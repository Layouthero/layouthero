// ED20 — raster export of named export areas (independent clipping rectangles).
// Uses the existing Rust WASM renderer and 2x derived document helper from ED14.
import {
  planExportAreaTargets,
  sha256Hex,
  type Document,
  type Node,
  type ExportAreaScale,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { layersLeftOut, reportedLayer } from "@layouthero/renderer";
import { translateNow } from "../i18n/index.ts";
import { coreMessageText } from "../i18n/coreMessages.ts";
import {
  assetDataUrl,
  collectImageLayers,
  collectInstanceImageLayers,
  documentImageLayerAssets,
} from "../canvas/assetLayers.ts";
import { collectImageFills, documentImageFillAssets } from "../canvas/imageFills.ts";
import { documentFontAssets, syncDocumentAssets } from "../canvas/rendererAssets.ts";
import { turnedBounds } from "../canvas/turnedBox.ts";
import type { SceneBox } from "../canvas/types.ts";
import { buildExportAreaDerivedDocument, drawArea, drawnInk, MAX_PICTURE_PIXELS, MAX_PICTURE_SIDE, pictureFits, planArea } from "@layouthero/export";

export { buildExportAreaDerivedDocument };

/** A stored project asset handed to the export so image fills and layers carry real pixels (D34). */
export interface ExportAssetInput {
  sha256: string;
  mimeType: string;
  bytes: Uint8Array;
}

function intersectsArea(box: { x: number; y: number; width: number; height: number }, width: number, height: number): boolean {
  return box.x < width && box.y < height && box.x + box.width > 0 && box.y + box.height > 0;
}

function sceneIntersecting(nodes: readonly SceneBox[], width: number, height: number): Set<string> {
  return new Set(nodes.filter((node) => intersectsArea(turnedBounds(node), width, height)).map((node) => node.id));
}

/** The stored assets this page's export actually draws (image fills and image layers). */
export function exportReferencedAssets(document: Document, pageId: string, assets: readonly ExportAssetInput[]): ExportAssetInput[] {
  const single = { ...document, manifest: { ...document.manifest, pages: document.manifest.pages.filter((p) => p.id.value === pageId) } };
  const wanted = new Set([...documentImageFillAssets(document), ...documentImageLayerAssets(single), ...documentFontAssets(document)]);
  return assets.filter((asset) => wanted.has(asset.sha256));
}

export interface ExportAreaRasterFile {
  areaId: string;
  areaName: string;
  fileName: string;
  width: number;
  height: number;
  scale: ExportAreaScale;
  mimeType: "image/png";
  bytes: Uint8Array;
  sha256: string;
  byteSize: number;
}

export interface ExportAreaManifestEntry {
  area_id: string;
  area_name: string;
  file: string;
  width: number;
  height: number;
  scale: ExportAreaScale;
  mime_type: "image/png";
  sha256: string;
  byte_size: number;
}

export interface ExportAreaManifest {
  kind: "layouthero.export-areas";
  format_version: 1;
  generated_at: string;
  page_id: string;
  page_name: string;
  scale: ExportAreaScale;
  files: ExportAreaManifestEntry[];
}

/** Something the PNG does not show completely. The export still succeeds; the user is told. */
export type ExportAreaWarning =
  | {
      kind: "shadow-clipped";
      areaId: string;
      nodeId: string;
      areaName: string;
      nodeName: string;
      /** How much of the shadow is missing on each side, in pixels of the page. */
      cut: { left: number; top: number; right: number; bottom: number };
    }
  /** Layers that lie in the area and that the engine could not draw. */
  | { kind: "layers-left-out"; areaId: string; areaName: string; layers: string[] };

export interface ExportAreasProgress {
  /** Areas finished. */
  done: number;
  total: number;
  /** Area being rendered, or the last one finished when `done === total`. */
  areaName: string;
}

export type ExportAreasResult =
  | {
      ok: true;
      files: ExportAreaRasterFile[];
      manifest: ExportAreaManifest;
      manifestText: string;
      /** Empty when nothing was lost. */
      warnings: ExportAreaWarning[];
    }
  | {
      ok: false;
      error: string;
      /** The caller aborted the run; nothing is returned. */
      cancelled?: true;
      /** An area is too large for one PNG at this scale; a smaller scale may work. */
      tooLarge?: true;
    };

function tooLarge(areaName: string, { width, height }: { width: number; height: number }): ExportAreasResult {
  return {
    ok: false,
    tooLarge: true,
    error: translateNow("exportAreas.err.tooLarge", {
      areaName,
      width,
      height,
      side: MAX_PICTURE_SIDE,
      megapixels: Math.floor(MAX_PICTURE_PIXELS / 1_000_000),
    }),
  };
}

function hasPngSignature(bytes: Uint8Array): boolean {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.byteLength < sig.length) return false;
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[i] !== sig[i]) return false;
  }
  return true;
}

/**
 * An area is an explicit crop, so a shadow that reaches past its edge is cut. The size of the PNG is
 * what the user asked for and the manifest records it, so it is not grown silently; instead every
 * outer shadow that the crop cuts is reported. A shadow that ends at the edge of its frame is not cut by the
 * area: the page shows it the same way and a larger area would not bring it back.
 */
function clippedShadows(
  target: { areaId: string; areaName: string; width: number; height: number; scale: number },
  derivedNodes: readonly Node[],
  scene: readonly SceneBox[],
): ExportAreaWarning[] {
  const out: ExportAreaWarning[] = [];
  const byId = new Map(derivedNodes.map((node) => [node.id.value, node]));
  const boxes = new Map(scene.map((box) => [box.id, box]));
  for (const box of scene) {
    const node = byId.get(box.id);
    const shadows = (node?.surface?.shadows ?? []).filter((shadow) => shadow.visible && shadow.kind === "outer");
    if (!node || shadows.length === 0 || box.painted === false) continue;
    const ink = drawnInk(box, node, shadows, byId, boxes);
    const cut = {
      left: Math.max(0, -ink.left),
      top: Math.max(0, -ink.top),
      right: Math.max(0, ink.right - target.width),
      bottom: Math.max(0, ink.bottom - target.height),
    };
    const most = Math.max(cut.left, cut.top, cut.right, cut.bottom);
    const reaches = ink.left < Math.min(target.width, ink.right) && ink.top < Math.min(target.height, ink.bottom) && ink.right > 0 && ink.bottom > 0;
    if (most < 0.5 || !reaches) continue;
    const onPage = (px: number) => Math.max(0, Math.ceil(px / target.scale - 1e-6));
    out.push({
      kind: "shadow-clipped",
      areaId: target.areaId,
      nodeId: node.id.value,
      areaName: target.areaName,
      nodeName: node.name,
      cut: { left: onPage(cut.left), top: onPage(cut.top), right: onPage(cut.right), bottom: onPage(cut.bottom) },
    });
  }
  return out;
}

export async function exportAreasToPng(input: {
  document: Document;
  pageId: string;
  scale: ExportAreaScale;
  renderer: RustRenderer;
  /**
   * Stored project assets. Image fills and image layers in an area are drawn from these; an
   * area that uses an asset missing here, or one that cannot be decoded, fails the export with
   * a clear message instead of producing a PNG with a placeholder or without the image.
   */
  assets?: readonly ExportAssetInput[];
  areaIds?: readonly string[];
  generatedAt?: string;
  /**
   * ED25: grow each PNG past its area so the outer shadows of the layers inside are complete.
   * Off by default: the area is then an exact crop and a cut shadow is only reported.
   */
  includeShadows?: boolean;
  /**
   * Draw boxes where emoji, Japanese or Korean letters belong when the font of the build cannot be read, instead of refusing: for a
   * picture that is only looked at, such as a screen of Play (V5-E03).
   */
  fontBoxes?: boolean;
  /** Called before each area and after the last one. */
  onProgress?: (progress: ExportAreasProgress) => void;
  /** Checked between areas and between the tiles of a large area. */
  signal?: AbortSignal;
}): Promise<ExportAreasResult> {
  const plan = planExportAreaTargets({
    document: input.document,
    pageId: input.pageId,
    scale: input.scale,
    ...(input.areaIds ? { areaIds: input.areaIds } : {}),
  });
  if (!plan.ok) return { ok: false, error: coreMessageText(plan.message) };

  const files: ExportAreaRasterFile[] = [];
  const warnings: ExportAreaWarning[] = [];
  try {
    const single = {
      ...input.document,
      manifest: { ...input.document.manifest, pages: input.document.manifest.pages.filter((p) => p.id.value === input.pageId) },
    };
    const assetUrls: Record<string, string> = {};
    for (const asset of exportReferencedAssets(input.document, input.pageId, input.assets ?? [])) {
      assetUrls[asset.sha256] = assetDataUrl(asset.mimeType, asset.bytes);
    }
    const assetSync = syncDocumentAssets(input.renderer, single, assetUrls, input.scale);
    if (assetSync.settled) await assetSync.settled;
    // A second pass reads the final status of assets that finished asynchronously (SVG).
    const assetStatus = syncDocumentAssets(input.renderer, single, assetUrls, input.scale).entries;
    let finished = 0;
    for (const target of plan.targets) {
      if (input.signal?.aborted) {
        return { ok: false, error: translateNow("exportAreas.progress.cancelled"), cancelled: true };
      }
      input.onProgress?.({ done: finished, total: plan.targets.length, areaName: target.areaName });
      if (!pictureFits(target.width, target.height)) return tooLarge(target.areaName, target);
      const derived = buildExportAreaDerivedDocument(
        input.document,
        input.pageId,
        target.rect,
        target.scale,
      );
      if (!derived) {
        return { ok: false, error: translateNow("exportAreas.err.nieZnalezionoStrony", { pageId: input.pageId }) };
      }
      const area = planArea(input.renderer, derived, target, input.includeShadows === true);
      const { width, height } = area.region;
      if (!pictureFits(width, height)) return tooLarge(target.areaName, area.region);
      const scene = await drawArea(input.renderer, area, input.signal);
      const png = scene.png;
      if (!png || png.byteLength === 0 || !hasPngSignature(png)) {
        return {
          ok: false,
          error: translateNow("exportAreas.err.renderNieZwrocilPoprawnegoPliku", { areaName: target.areaName }),
        };
      }
      // D34: the renderer paints image fills and image layers. Neither may be replaced by a
      // placeholder without telling the user.
      const derivedPage = derived.manifest.pages[0]!;
      warnings.push(...clippedShadows({ ...target, width, height }, derivedPage.nodes, scene.nodes));
      const inArea = sceneIntersecting(scene.nodes, width, height);
      const leftOut = layersLeftOut(derived, scene).filter((layer) => inArea.has(layer.id));
      if (leftOut.length > 0) warnings.push({ kind: "layers-left-out", areaId: target.areaId, areaName: target.areaName, layers: leftOut.map((layer) => layer.name) });
      const fills = collectImageFills(derivedPage, scene.nodes).filter((fill) => inArea.has(fill.nodeId));
      const incomplete = new Set(scene.diagnostics.filter((d) => d.code.startsWith("ASSET_")).map((d) => d.nodeId));
      const layers = [
        ...collectImageLayers(derivedPage, scene.nodes).filter((layer) => inArea.has(layer.nodeId)),
        ...collectInstanceImageLayers(derived, derivedPage, scene.nodes).filter(
          // Only the engine knows which layers of an instance are shown; it names the instances with a gap.
          (layer) => incomplete.has(layer.nodeId.split("/")[0]!) && intersectsArea(turnedBounds(layer), width, height),
        ),
      ];
      const missing = new Set<string>();
      const unreadable = new Set<string>();
      for (const item of [...fills, ...layers]) {
        if (!assetUrls[item.sha256]) missing.add(item.sha256);
        else if (assetStatus.get(item.sha256)?.status !== "ready") unreadable.add(item.sha256);
      }
      // The engine names a layer inside an instance `instance__layer`; the boxes of the scene name the instance.
      const reportedInArea = (code: string) =>
        scene.diagnostics.some((entry) => entry.code === code && [...inArea].some((id) => entry.nodeId === id || entry.nodeId?.startsWith(`${id}__`)));
      // A text whose font file is not here is not drawn at all; a picture without it would say nothing.
      const fontless = scene.diagnostics.some(
        (entry) => entry.code === "FONT_FILE_MISSING" && inArea.has(reportedLayer(entry.nodeId ?? "", (id) => inArea.has(id))),
      );
      if (fontless) {
        return { ok: false, error: translateNow("exportAreas.err.fontMissing", { areaName: target.areaName }) };
      }
      // Nor would one with boxes where emoji, Japanese or Korean letters belong, because the font of the
      // build did not load (V5-E03).
      if (!input.fontBoxes && reportedInArea("EMOJI_FONT_MISSING")) {
        return { ok: false, error: translateNow("exportAreas.err.emojiFontMissing", { areaName: target.areaName }) };
      }
      if (!input.fontBoxes && reportedInArea("CJK_FONT_MISSING")) {
        return { ok: false, error: translateNow("exportAreas.err.cjkFontMissing", { areaName: target.areaName }) };
      }
      if (missing.size > 0) {
        return {
          ok: false,
          error: translateNow("exportAreas.err.brakObrazow", { areaName: target.areaName, count: missing.size }),
        };
      }
      if (unreadable.size > 0) {
        return {
          ok: false,
          error: translateNow("exportAreas.err.obrazNieDoOdczytania", { areaName: target.areaName, count: unreadable.size }),
        };
      }
      const sha256 = await sha256Hex(png);
      files.push({
        areaId: target.areaId,
        areaName: target.areaName,
        fileName: target.fileName,
        width,
        height,
        scale: target.scale,
        mimeType: "image/png",
        bytes: png,
        sha256,
        byteSize: png.byteLength,
      });
      finished += 1;
      // Let the page handle input (progress repaint, Cancel) between areas on the main-thread path.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    const last = plan.targets[plan.targets.length - 1];
    if (last) input.onProgress?.({ done: finished, total: plan.targets.length, areaName: last.areaName });
  } catch (cause) {
    if (input.signal?.aborted) {
      return { ok: false, error: translateNow("exportAreas.progress.cancelled"), cancelled: true };
    }
    return {
      ok: false,
      error: translateNow("exportAreas.err.nieUdaloSieWyrenderyzowacObszaru", { cause: cause instanceof Error ? cause.message : String(cause) }),
    };
  }

  const manifest: ExportAreaManifest = {
    kind: "layouthero.export-areas",
    format_version: 1,
    generated_at: input.generatedAt ?? new Date().toISOString(),
    page_id: plan.pageId,
    page_name: plan.pageName,
    scale: plan.scale,
    files: files.map((file) => ({
      area_id: file.areaId,
      area_name: file.areaName,
      file: file.fileName,
      width: file.width,
      height: file.height,
      scale: file.scale,
      mime_type: file.mimeType,
      sha256: file.sha256,
      byte_size: file.byteSize,
    })),
  };
  return {
    ok: true,
    files,
    manifest,
    manifestText: JSON.stringify(manifest, null, 2),
    warnings,
  };
}
