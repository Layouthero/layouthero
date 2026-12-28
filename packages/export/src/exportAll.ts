// V5-F14: "Export all": the files of the rows a design keeps, drawn one after another. The editor, the command line
// and the MCP tool share it; each says where a file goes. A file that cannot be made is listed with the reason, and
// the rest is made. A document is never changed.
import type { Document, ExportEntry } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import type { PictureEncoder } from "./encoders";
import { pictureFile, pictureProblem, type ImageProblem, type PictureFile, type PictureInput, type PictureLoss } from "./picture";

export interface ExportAllInput {
  document: Document;
  /** What `planExportAll` listed. */
  entries: readonly ExportEntry[];
  renderer: RustRenderer;
  imageProblem: ImageProblem;
  /** Writes the formats other than PNG. */
  encode?: PictureEncoder;
  /** The stored bytes of the pictures; an SVG holds those of a PNG or a JPEG, without what a camera wrote beside them. */
  originals?: PictureInput["originals"];
  signal?: AbortSignal;
  /** Fewer pixels than the format allows, for a caller that cannot take a large picture. */
  maxPixels?: number;
  /** For an agent: private and confidential layers are grey boxes. */
  withhold?: boolean;
}

/** The most files and bytes one export makes. */
export interface ExportLimits {
  files: number;
  bytes: number;
}

/** A listed file, with what its SVG or PDF does not hold as shapes. */
export type MadeEntry = ExportEntry & { losses?: PictureLoss[]; fontsNotInside?: true };

const noted = (entry: ExportEntry, made: PictureFile): MadeEntry => ({
  ...entry,
  ...(made.losses?.length ? { losses: made.losses } : {}),
  ...(made.fontsNotInside ? { fontsNotInside: true as const } : {}),
});

/** The files passed the byte limit; the numbers, for a caller that words the refusal itself. */
export interface OverLimit {
  drawn: number;
  total: number;
  bytes: number;
  limit: number;
}

export type ExportAllResult =
  | { ok: true; files: MadeEntry[]; missing: ExportEntry[]; bytes: number }
  | { ok: false; message: string; cancelled?: true; over?: OverLimit };

const size = (bytes: number): string => `${Math.ceil(bytes / (1024 * 1024))} MiB`;

export const tooLargeToExport = (drawn: number, total: number, bytes: number, limit: number): { message: string; over: OverLimit } => ({
  over: { drawn, total, bytes, limit },
  message: `The first ${drawn} of ${total} files are ${size(bytes)}. One export holds at most ${size(limit)}; export fewer layers at a time.`,
});

/** Why this many files are not exported in one go; null when they are. */
export const exportCountProblem = (count: number, limits: ExportLimits): string | null =>
  count > limits.files ? `This is ${count} files. One export holds at most ${limits.files}; export fewer layers at a time.` : null;

const inputOf = (input: ExportAllInput, entry: ExportEntry): PictureInput => ({
  document: input.document,
  request: entry.request,
  renderer: input.renderer,
  imageProblem: input.imageProblem,
  ...(input.encode ? { encode: input.encode } : {}),
  ...(input.originals ? { originals: input.originals } : {}),
  ...(input.signal ? { signal: input.signal } : {}),
  ...(input.maxPixels !== undefined ? { maxPixels: input.maxPixels } : {}),
  ...(input.withhold ? { withhold: true } : {}),
});

/**
 * The list before the export starts: each entry with the reason it will be missing, where that is known without
 * drawing. A file can still turn out to be missing: its size with shadows is known only when it is drawn. An SVG
 * or a PDF is written here, so that what it leaves out is said before the export.
 */
export async function checkExport(input: ExportAllInput): Promise<MadeEntry[]> {
  const checked: MadeEntry[] = [];
  for (const entry of input.entries) {
    input.signal?.throwIfAborted();
    if (entry.missing) {
      checked.push(entry);
      continue;
    }
    // A file of shapes is written here too: what it leaves out, and what stops it, is known only by writing it.
    if (entry.request.format === "svg" || entry.request.format === "pdf") {
      const made = await pictureFile(inputOf(input, entry));
      checked.push(made.ok ? noted(entry, made) : { ...entry, missing: made.message });
      continue;
    }
    const problem = await pictureProblem(inputOf(input, entry));
    checked.push(problem ? { ...entry, missing: problem.message } : entry);
  }
  return checked;
}

/**
 * Draws every file and gives it to `write`. Too many files are refused before anything is drawn; files that
 * together are too large stop the export where they pass the limit, and nothing of it is to be kept.
 */
export async function exportAll(
  input: ExportAllInput,
  options: { limits?: ExportLimits; write: (entry: ExportEntry, bytes: Uint8Array) => void | Promise<void>; onProgress?: (done: number, total: number) => void },
): Promise<ExportAllResult> {
  const { entries, signal } = input;
  const tooMany = options.limits ? exportCountProblem(entries.length, options.limits) : null;
  if (tooMany) return { ok: false, message: tooMany };
  const files: MadeEntry[] = [];
  const missing: ExportEntry[] = [];
  let bytes = 0;
  for (const [at, entry] of entries.entries()) {
    if (signal?.aborted) return { ok: false, message: "The export was cancelled.", cancelled: true };
    options.onProgress?.(at, entries.length);
    if (entry.missing) {
      missing.push(entry);
      continue;
    }
    const made = await pictureFile(inputOf(input, entry));
    if (!made.ok) {
      if (made.cancelled) return { ok: false, message: made.message, cancelled: true };
      missing.push({ ...entry, missing: made.message });
      continue;
    }
    bytes += made.bytes.byteLength;
    if (options.limits && bytes > options.limits.bytes) {
      return { ok: false, ...tooLargeToExport(files.length + 1, entries.length, bytes, options.limits.bytes) };
    }
    await options.write(entry, made.bytes);
    files.push(noted(entry, made));
  }
  options.onProgress?.(entries.length, entries.length);
  return { ok: true, files, missing, bytes };
}
