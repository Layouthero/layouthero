// V5-F14: the files of "Assets", made from the list of `planHandOver`. The editor, the command line and the MCP tool
// share it, so a developer or an agent gets the same bytes as a person. A stored picture goes as it is, without the
// data a camera or a program wrote beside it unless that is asked for; everything else is drawn. A file that cannot
// be made is listed with the reason, and the rest is made.
import { gifInfo, svgSize, validateImage, type Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import type { HandOverFile } from "./assetPlan";
import type { PictureEncoder } from "./encoders";
import { exportCountProblem, tooLargeToExport, type ExportLimits, type OverLimit } from "./exportAll";
import { withoutPhotoData } from "./photoBytes";
import { isSvg } from "./svgBytes";
import { pictureFile, pictureProblem, type ImageProblem, type PictureInput, type PictureLoss } from "./picture";

export const MANIFEST_PATH = "manifest.json";

export interface HandOverInput {
  /** The design and the files of `planHandOver`. */
  document: Document;
  files: readonly HandOverFile[];
  /** The stored bytes of the pictures. */
  assets: Record<string, Uint8Array>;
  renderer: RustRenderer;
  imageProblem: ImageProblem;
  /** Writes the formats other than PNG. */
  encode?: PictureEncoder;
  signal?: AbortSignal;
  /** Fewer pixels than the format allows, for a caller that cannot take a large picture. */
  maxPixels?: number;
  /** For an agent: private and confidential layers are grey boxes. */
  withhold?: boolean;
}

export interface MadeFile {
  path: string;
  kind: HandOverFile["kind"];
  name: string;
  page: string;
  width: number;
  height: number;
  bytes: number;
  losses?: PictureLoss[];
  fontsNotInside?: true;
  /** A picture handed over as itself that moves: a GIF with two or more frames. */
  animated?: true;
}

export interface MissingFile {
  path: string;
  name: string;
  page: string;
  reason: string;
}

export type HandOverResult =
  | { ok: true; files: MadeFile[]; missing: MissingFile[]; bytes: number }
  | { ok: false; message: string; cancelled?: true; over?: OverLimit };

const missingFile = (file: HandOverFile, reason: string): MissingFile => ({ path: file.path, name: file.name, page: file.page_name, reason });

const NOT_THERE = "The picture is not in the project.";
const UNREADABLE = "The picture cannot be read.";
const NOT_CLEANED = "Its photo data cannot be removed, so this file is left out.";

/** The size of a stored picture in its own pixels; an SVG says it in its first tag. */
function pictureSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (!isSvg(bytes)) return validateImage(bytes).info ?? null;
  const { width, height } = svgSize(new TextDecoder().decode(bytes));
  return width > 0 && height > 0 ? { width, height } : null;
}

/** The stored picture as it is handed over, or why it cannot be. It never goes with what a camera or a program wrote
 * beside its pixels, as no picture of the editor does. */
function stored(input: HandOverInput, ref: string): { bytes: Uint8Array; width: number; height: number } | string {
  const bytes = input.assets[ref];
  if (!bytes) return NOT_THERE;
  const size = pictureSize(bytes);
  if (!size) return UNREADABLE;
  const taken = withoutPhotoData(bytes);
  return taken ? { bytes: taken, width: size.width, height: size.height } : NOT_CLEANED;
}

/** A page that holds one stored picture at its own size, to write it in another format or size. */
function pictureDocument(document: Document, pageId: string, ref: string, width: number, height: number): Document {
  const page = document.manifest.pages.find((item) => item.id.value === pageId)!;
  const id = { value: "picture" };
  const node = {
    id, kind: "image", name: "picture", parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width, height, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
    paint: { kind: "none" }, asset_ref: ref, component_ref: null, overrides: {}, semantic_role: null,
  } as Document["manifest"]["pages"][number]["nodes"][number];
  return {
    ...document,
    manifest: { ...document.manifest, pages: [{ id: page.id, name: page.name, ordered_root_ids: [id], nodes: [node] }] },
    tokens: [],
    components: [],
  };
}

/** What draws a file, or why it cannot be drawn. */
function drawing(input: HandOverInput, file: HandOverFile): PictureInput | string {
  const request = file.request!;
  let document = input.document;
  if (file.kind === "picture") {
    // Drawn anew, so whether its photo data could be cut out of the stored bytes does not matter.
    const bytes = input.assets[file.asset_ref!];
    const size = bytes && pictureSize(bytes);
    if (!size) return bytes ? UNREADABLE : NOT_THERE;
    document = pictureDocument(input.document, request.page_id, file.asset_ref!, size.width, size.height);
  }
  return {
    document,
    request,
    renderer: input.renderer,
    imageProblem: input.imageProblem,
    originals: input.assets,
    ...(input.encode ? { encode: input.encode } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.maxPixels !== undefined ? { maxPixels: input.maxPixels } : {}),
    ...(input.withhold ? { withhold: true } : {}),
  };
}

/** The list before anything is written: what will be missing, where that is known without drawing. */
export async function checkHandOver(input: HandOverInput): Promise<{ files: HandOverFile[]; missing: MissingFile[] }> {
  const files: HandOverFile[] = [];
  const missing: MissingFile[] = [];
  for (const file of input.files) {
    input.signal?.throwIfAborted();
    let reason: string | null = null;
    if (file.original) {
      const picture = stored(input, file.original);
      if (typeof picture === "string") reason = picture;
    } else {
      const from = drawing(input, file);
      reason = typeof from === "string" ? from : ((await pictureProblem(from))?.message ?? null);
    }
    if (reason) missing.push(missingFile(file, reason));
    else files.push(file);
  }
  return { files, missing };
}

/** The list of what was handed over, for a program. The same design gives the same bytes. */
export function handOverManifest(files: readonly MadeFile[], missing: readonly MissingFile[]): Uint8Array {
  const listed = files.map(({ path, kind, name, page, width, height, bytes, animated }) => ({ path, kind, name, page, width, height, bytes, ...(animated ? { animated: true } : {}) }));
  return new TextEncoder().encode(`${JSON.stringify({ version: 1, files: listed, missing }, null, 2)}\n`);
}

/**
 * Makes every file and gives it to `write`. Too many files are refused before anything is made; files that together
 * are too large stop where they pass the limit, and nothing of it is to be kept.
 */
export async function handOver(
  input: HandOverInput,
  options: { limits?: ExportLimits; write: (path: string, bytes: Uint8Array) => void | Promise<void>; onProgress?: (done: number, total: number) => void },
): Promise<HandOverResult> {
  const { signal } = input;
  const total = input.files.length;
  const tooMany = options.limits ? exportCountProblem(total, options.limits) : null;
  if (tooMany) return { ok: false, message: tooMany };
  const files: MadeFile[] = [];
  const missing: MissingFile[] = [];
  let bytes = 0;
  const cancelled = { ok: false, message: "The export was cancelled.", cancelled: true } as const;
  for (const [at, file] of input.files.entries()) {
    if (signal?.aborted) return cancelled;
    options.onProgress?.(at, total);
    let made: { bytes: Uint8Array; width: number; height: number; losses?: PictureLoss[]; fontsNotInside?: true };
    if (file.original) {
      const picture = stored(input, file.original);
      if (typeof picture === "string") {
        missing.push(missingFile(file, picture));
        continue;
      }
      made = picture;
    } else {
      const from = drawing(input, file);
      if (typeof from === "string") {
        missing.push(missingFile(file, from));
        continue;
      }
      const picture = await pictureFile(from);
      if (!picture.ok) {
        if (picture.cancelled) return cancelled;
        missing.push(missingFile(file, picture.message));
        continue;
      }
      made = picture;
    }
    bytes += made.bytes.byteLength;
    if (options.limits && bytes > options.limits.bytes) return { ok: false, ...tooLargeToExport(files.length + 1, total, bytes, options.limits.bytes) };
    await options.write(file.path, made.bytes);
    files.push({
      path: file.path,
      kind: file.kind,
      name: file.name,
      page: file.page_name,
      width: made.width,
      height: made.height,
      bytes: made.bytes.byteLength,
      ...(made.losses?.length ? { losses: made.losses } : {}),
      ...(made.fontsNotInside ? { fontsNotInside: true as const } : {}),
      ...(file.original && (gifInfo(input.assets[file.original])?.frames ?? 0) >= 2 ? { animated: true as const } : {}),
    });
  }
  options.onProgress?.(total, total);
  return { ok: true, files, missing, bytes };
}
