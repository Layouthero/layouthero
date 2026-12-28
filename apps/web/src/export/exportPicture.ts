// V5-F14: one picture for the editor. The drawing is the export package's (the command line uses the same); added
// here are the stored files of the design, the encoders of this app, the file name and the words of a refusal.
import { pictureFileName, PICTURE_FORMAT_NAMES, PICTURE_MIME_TYPES, type Document, type PictureRequest } from "@layouthero/core";
import { pictureFile, type PictureLoss } from "@layouthero/export";
import { pictureEncoder, type LoadEncoder } from "@layouthero/export/src/encoders";
import type { RustRenderer } from "@layouthero/renderer";
import { assetDataUrl } from "../canvas/assetLayers.ts";
import { syncDocumentAssets } from "../canvas/rendererAssets.ts";
import { knownCoreMessage } from "../i18n/coreMessages.ts";
import { translateNow } from "../i18n/index.ts";
import { exportReferencedAssets, type ExportAssetInput } from "./exportAreas.ts";
import { EncoderUnavailable } from "./encoderLoader.ts";

export interface PictureRunInput {
  document: Document;
  request: PictureRequest;
  /** The stored files of the design; those the picture does not use are left alone. */
  assets: ExportAssetInput[];
}

export type PictureStage = "drawing" | "writing";

export type PictureRunResult =
  | { ok: true; name: string; width: number; height: number; scale: number; bytes: Uint8Array; fileName: string; mimeType: string; hidden?: string[]; leftOut?: string[]; losses?: PictureLoss[]; fontsNotInside?: true; textAsShapes?: true; preview?: Uint8Array }
  | { ok: false; message: string; cancelled?: true };

export interface PictureRunDeps {
  renderer: RustRenderer;
  encoders: LoadEncoder;
  signal?: AbortSignal;
  onStage?: (stage: PictureStage) => void;
}

/** The longest edge of the picture the window shows for a PDF. */
const PREVIEW_SIDE = 2048;

/** The longest edge an SVG is drawn at when the request gives a width or a height instead of a scale. */
const SVG_SCALE_FOR_A_SIDE = 4;

/** Refusals that name a layer, a page or an export area by its id, which no person knows. */
const GONE = [/^Layer .+ is not on this page\.$/, /^Page .+ is not part of this document\.$/, /^Export area .+ (?:is not on this page|was not found on page .+)\.$/];

/** A refusal in the words of the interface; one the app does not know is not shown as it came. */
function refusalText(message: string): string {
  if (GONE.some((pattern) => pattern.test(message))) return translateNow("picture.gone");
  return knownCoreMessage(message) ?? translateNow("picture.failed");
}

const cancelled = (): PictureRunResult => ({ ok: false, message: translateNow("core.picture.cancelled"), cancelled: true });

export async function exportPicture({ document, request, assets }: PictureRunInput, { renderer, encoders, signal, onStage }: PictureRunDeps): Promise<PictureRunResult> {
  try {
    if (signal?.aborted) return cancelled();
    onStage?.("drawing");
    const pages = document.manifest.pages.filter((page) => page.id.value === request.page_id);
    const single = { ...document, manifest: { ...document.manifest, pages } };
    const urls: Record<string, string> = {};
    // An SVG holds the stored bytes of a PNG or a JPEG as they are, as the command line's does.
    const originals: Record<string, Uint8Array> = {};
    for (const asset of exportReferencedAssets(document, request.page_id, assets)) {
      urls[asset.sha256] = assetDataUrl(asset.mimeType, asset.bytes);
      originals[asset.sha256] = asset.bytes;
    }
    const scale = request.size.by === "scale" ? request.size.value : SVG_SCALE_FOR_A_SIDE;
    const sync = syncDocumentAssets(renderer, single, urls, scale);
    if (sync.settled) await sync.settled;
    // A second pass reads the status of the images that finished drawing afterwards (SVG).
    const images = syncDocumentAssets(renderer, single, urls, scale).entries;
    const input = {
      document,
      renderer,
      imageProblem: (ref: string) => (!urls[ref] ? ("missing" as const) : images.get(ref)?.status !== "ready" ? ("unreadable" as const) : null),
      originals,
      encode: pictureEncoder(encoders),
      ...(signal ? { signal } : {}),
    };
    const made = await pictureFile({ ...input, request, onWrite: () => onStage?.("writing") });
    if (!made.ok) return made.cancelled ? cancelled() : { ok: false, message: refusalText(made.message) };
    const { name, width, height, bytes } = made;
    // No browser draws a PDF in an image, so the window gets the engine's picture of the same layers to show.
    let preview: Uint8Array | undefined;
    if (request.format === "pdf") {
      const { pdf: _settings, ...settings } = request;
      const shrink = PREVIEW_SIDE / Math.max(width, height);
      const size = shrink < 1 ? { by: "width" as const, value: Math.max(1, Math.round(width * shrink)) } : request.size;
      const drawn = await pictureFile({ ...input, request: { ...settings, format: "png", size } });
      if (!drawn.ok) return drawn.cancelled ? cancelled() : { ok: false, message: refusalText(drawn.message) };
      preview = drawn.bytes;
    }
    return {
      ok: true,
      name,
      width,
      height,
      scale: made.scale,
      bytes,
      fileName: pictureFileName(name, request.format, []),
      mimeType: PICTURE_MIME_TYPES[request.format],
      ...(made.hidden ? { hidden: made.hidden } : {}),
      ...(made.leftOut ? { leftOut: made.leftOut } : {}),
      ...(made.losses ? { losses: made.losses } : {}),
      ...(made.fontsNotInside ? { fontsNotInside: made.fontsNotInside } : {}),
      ...(made.textAsShapes ? { textAsShapes: made.textAsShapes } : {}),
      ...(preview ? { preview } : {}),
    };
  } catch (cause) {
    if (signal?.aborted) return cancelled();
    if (cause instanceof EncoderUnavailable) return { ok: false, message: translateNow("picture.encoderMissing", { format: PICTURE_FORMAT_NAMES[cause.format] }) };
    return { ok: false, message: translateNow("picture.failed") };
  }
}
