// V5-F14: the files of "Assets" for the editor. The list and the drawing are the export package's (the command line
// uses the same); added here are the encoders of this app, the ZIP and its `manifest.json`. Runs in the export
// worker, or on the page where a worker cannot draw.
import type { Document } from "@layouthero/core";
import { handOver, handOverManifest, MANIFEST_PATH, type MadeFile, type MissingFile } from "@layouthero/export/src/assetHandOver";
import type { HandOverFile } from "@layouthero/export/src/assetPlan";
import type { PictureInput } from "@layouthero/export/src/picture";
import { pictureEncoder, type LoadEncoder } from "@layouthero/export/src/encoders";
import { writeZip, type ZipEntry } from "@layouthero/export/src/zip";
import type { ExportLimits, OverLimit } from "@layouthero/export/src/exportAll";
import type { RustRenderer } from "@layouthero/renderer";
import { assetDataUrl } from "../../canvas/assetLayers.ts";
import { syncDocumentAssets } from "../../canvas/rendererAssets.ts";
import type { ExportAssetInput } from "../exportAreas.ts";

export interface AssetsRunInput {
  /** The design of `planHandOver`: without what is withheld. */
  document: Document;
  files: HandOverFile[];
  assets: ExportAssetInput[];
  limits: ExportLimits;
  /** One ZIP with its list, or the files one by one. */
  zip: boolean;
}

export type AssetsRunResult =
  | { ok: true; zip?: Uint8Array; files: { path: string; bytes: Uint8Array }[]; made: MadeFile[]; missing: MissingFile[] }
  | { ok: false; cancelled?: true; over?: OverLimit; message: string };

export interface AssetsRunDeps {
  renderer: RustRenderer;
  encoders: LoadEncoder;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/** The longest edge an SVG is drawn at where a row gives a width or a height instead of a scale. */
const SVG_SCALE_FOR_A_SIDE = 4;

/** Gives the renderer the images and fonts of every page that has a file to draw, once. */
async function registerFiles({ document, files, assets }: AssetsRunInput, renderer: RustRenderer): Promise<PictureInput["imageProblem"]> {
  const drawn = files.filter((file) => file.request);
  if (drawn.length === 0) return () => null;
  const pageIds = new Set(drawn.map((file) => file.page_id));
  const used = { ...document, manifest: { ...document.manifest, pages: document.manifest.pages.filter((page) => pageIds.has(page.id.value)) } };
  const urls: Record<string, string> = {};
  for (const asset of assets) urls[asset.sha256] = assetDataUrl(asset.mimeType, asset.bytes);
  const scale = Math.max(1, ...drawn.map((file) => (file.request!.size.by === "scale" ? file.request!.size.value : SVG_SCALE_FOR_A_SIDE)));
  const sync = syncDocumentAssets(renderer, used, urls, scale);
  if (sync.settled) await sync.settled;
  // A second pass reads the status of the images that finished drawing afterwards (SVG).
  const images = syncDocumentAssets(renderer, used, urls, scale).entries;
  return (ref) => (!urls[ref] ? "missing" : images.get(ref)?.status !== "ready" ? "unreadable" : null);
}

export async function runAssets(input: AssetsRunInput, { renderer, encoders, signal, onProgress }: AssetsRunDeps): Promise<AssetsRunResult> {
  const files: ZipEntry[] = [];
  const made = await handOver(
    {
      document: input.document,
      files: input.files,
      assets: Object.fromEntries(input.assets.map((asset) => [asset.sha256, asset.bytes])),
      renderer,
      imageProblem: await registerFiles(input, renderer),
      encode: pictureEncoder(encoders),
      ...(signal ? { signal } : {}),
    },
    { limits: input.limits, write: (path, bytes) => void files.push({ path, bytes }), ...(onProgress ? { onProgress } : {}) },
  );
  if (!made.ok) return made;
  if (!input.zip) return { ok: true, files, made: made.files, missing: made.missing };
  files.push({ path: MANIFEST_PATH, bytes: handOverManifest(made.files, made.missing) });
  return { ok: true, zip: writeZip(files), files: [], made: made.files, missing: made.missing };
}
