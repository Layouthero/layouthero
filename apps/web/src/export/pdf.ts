// X.08: minimal PDF writer, no dependency. One page per raster image (an export area drawn by the
// real renderer), page size = the area's size at 1x converted to points. The output is a raster PDF:
// text is not selectable and nothing is vector. Deterministic: no dates, fixed object order.
//
// PNG input must be the renderer's 8-bit RGB or RGBA, non-interlaced (anything else is refused).
// Pixels are inflated, un-filtered, split into RGB + soft-mask alpha and re-deflated, because a PDF
// cannot embed RGBA PNG data directly.

import { pngPixels, type PngPixels } from "@layouthero/export";

export interface PdfPageInput {
  /** PNG bytes of the page image. */
  png: Uint8Array;
  /** Page size in CSS px at 1x; the PNG may have more pixels (scale). */
  widthPx: number;
  heightPx: number;
}

/** `code` picks the localized text in the UI; `message` is for developers and tests. */
export type PdfErrorCode = "input" | "unavailable" | "empty" | "cancelled";
export class PdfExportError extends Error {
  readonly code: PdfErrorCode;
  constructor(message: string, code: PdfErrorCode = "input") {
    super(message);
    this.code = code;
  }
}

async function compress(bytes: Uint8Array): Promise<Uint8Array> {
  const Stream = globalThis.CompressionStream;
  if (typeof Stream !== "function") throw new PdfExportError("Compression streams are not available in this browser.", "unavailable");
  const source = new Response(new Uint8Array(bytes)).body;
  if (!source) throw new PdfExportError("Could not stream the image data.");
  return new Uint8Array(await new Response(source.pipeThrough(new Stream("deflate"))).arrayBuffer());
}

export async function decodePngPixels(png: Uint8Array): Promise<PngPixels> {
  if (typeof globalThis.DecompressionStream !== "function") throw new PdfExportError("Compression streams are not available in this browser.", "unavailable");
  try {
    return await pngPixels(png);
  } catch (cause) {
    throw new PdfExportError(cause instanceof Error ? cause.message : "Could not read the image.");
  }
}

const PT_PER_PX = 0.75;
const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

export interface PdfBuildOptions {
  /** Called after each page is written. */
  onProgress?: (done: number, total: number) => void;
  /** Checked between pages; aborting throws a `PdfExportError` with code `cancelled`. */
  signal?: AbortSignal;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new PdfExportError("PDF export was cancelled.", "cancelled");
}

export async function buildPdf(pages: readonly PdfPageInput[], options: PdfBuildOptions = {}): Promise<Uint8Array> {
  if (pages.length === 0) throw new PdfExportError("A PDF needs at least one page.", "empty");
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (data: Uint8Array | string) => {
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    chunks.push(bytes);
    length += bytes.byteLength;
  };
  const object = (id: number, head: string, stream?: Uint8Array) => {
    offsets[id] = length;
    push(`${id} 0 obj\n${head}`);
    if (stream) {
      push("\nstream\n");
      push(stream);
      push("\nendstream");
    }
    push("\nendobj\n");
  };

  // Object ids: 1 catalog, 2 page tree, then per page: page, content, image, [soft mask].
  const ids: Array<{ page: number; content: number; image: number; mask: number | null }> = [];
  const decoded: PngPixels[] = [];
  let next = 3;
  for (const page of pages) {
    throwIfAborted(options.signal);
    const raw = await decodePngPixels(page.png);
    decoded.push(raw);
    ids.push({ page: next, content: next + 1, image: next + 2, mask: raw.alpha ? next + 3 : null });
    next += raw.alpha ? 4 : 3;
  }

  push("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${ids.map((i) => `${i.page} 0 R`).join(" ")}] >>`);
  for (const [index, page] of pages.entries()) {
    throwIfAborted(options.signal);
    const id = ids[index]!;
    const raw = decoded[index]!;
    const w = fmt(page.widthPx * PT_PER_PX);
    const h = fmt(page.heightPx * PT_PER_PX);
    object(
      id.page,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${id.image} 0 R >> >> /Contents ${id.content} 0 R >>`,
    );
    const content = encoder.encode(`q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`);
    object(id.content, `<< /Length ${content.byteLength} >>`, content);
    const rgb = await compress(raw.rgb);
    object(
      id.image,
      `<< /Type /XObject /Subtype /Image /Width ${raw.width} /Height ${raw.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode${id.mask ? ` /SMask ${id.mask} 0 R` : ""} /Length ${rgb.byteLength} >>`,
      rgb,
    );
    if (id.mask && raw.alpha) {
      const alpha = await compress(raw.alpha);
      object(
        id.mask,
        `<< /Type /XObject /Subtype /Image /Width ${raw.width} /Height ${raw.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${alpha.byteLength} >>`,
        alpha,
      );
    }
    options.onProgress?.(index + 1, pages.length);
  }
  const xref = length;
  const count = next;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id += 1) push(`${String(offsets[id]!).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}
